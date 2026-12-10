# Parts Inventory - one-step Windows setup.
#
# Installs what is missing (Git, Node.js, PostgreSQL), downloads the app, creates the
# database, opens the firewall port, and makes the app start by itself when Windows starts.
# Safe to run again: it skips what is already done.
#
# Run in PowerShell as Administrator:
#   & ([scriptblock]::Create((irm https://raw.githubusercontent.com/gieyon15-skb/SIM/main/scripts/install.ps1)))
# or double-click Setup.bat in the app folder.

param(
  [string]$InstallDir = 'C:\SIM',
  [string]$Branch = 'main',
  [int]$Port = 3000
)

$ErrorActionPreference = 'Stop'
$InstallDir = [IO.Path]::GetFullPath($InstallDir).TrimEnd('\')
$RepoUrl = 'https://github.com/gieyon15-skb/SIM.git'
$TaskName = 'Parts Inventory'
$BackupTaskName = 'Parts Inventory Backup'

# Turn off QuickEdit for this window: otherwise one click inside it silently pauses the script.
try {
  Add-Type -Namespace SimConsole -Name Mode -MemberDefinition @'
[DllImport("kernel32.dll")] public static extern IntPtr GetStdHandle(int h);
[DllImport("kernel32.dll")] public static extern bool GetConsoleMode(IntPtr h, out uint m);
[DllImport("kernel32.dll")] public static extern bool SetConsoleMode(IntPtr h, uint m);
'@ -ErrorAction Stop
  $h = [SimConsole.Mode]::GetStdHandle(-10); $m = 0
  if ([SimConsole.Mode]::GetConsoleMode($h, [ref]$m)) { [SimConsole.Mode]::SetConsoleMode($h, ($m -band (-bnot 0x40)) -bor 0x80) | Out-Null }
} catch {}

function Step($msg) { Write-Host "`n==> $msg" -ForegroundColor Cyan }
function Ok($msg)   { Write-Host "    $msg" -ForegroundColor Green }
function Fail($msg) { Write-Host "`nSETUP STOPPED: $msg" -ForegroundColor Red; throw $msg }

# Run a program whose error output should be ignored. (Windows PowerShell 5.1 would
# otherwise stop the script when a program writes to stderr under 'Stop'.)
function Quiet([scriptblock]$sb) {
  $ErrorActionPreference = 'Continue'
  & $sb 2>&1 | Out-Null
}

function Refresh-Path {
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' +
              [Environment]::GetEnvironmentVariable('Path', 'User')
}

function New-Password([int]$len = 24) {
  $chars = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'.ToCharArray()
  $bytes = New-Object byte[] $len
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  -join ($bytes | ForEach-Object { $chars[$_ % $chars.Length] })
}

function Winget-Install($id, $extra = @()) {
  Write-Host "    Installing $id with winget. This can take several minutes with no new output; please wait." -ForegroundColor Yellow
  Write-Host "    (Do not click inside this window: that pauses it. If the title starts with 'Select', press Esc.)" -ForegroundColor Yellow
  # --source winget skips the Microsoft Store source, which can stall on first use.
  $wargs = @('install', '--id', $id, '--exact', '--source', 'winget', '--silent', '--disable-interactivity',
             '--accept-package-agreements', '--accept-source-agreements') + $extra
  & winget @wargs | Out-Host
  $code = $LASTEXITCODE
  Refresh-Path
  # 0 = ok, 0x8A15002B = already installed, 0x8A150109/0x8A15010A = installed but wants a restart
  if ($code -in 0, -1978335189, -1978334967, -1978334966) { return $true }
  Write-Host "    winget reported code $code ($('0x{0:X8}' -f $code)) for $id." -ForegroundColor Yellow
  return $false
}

function Show-PgInstallLog {
  $logs = Get-ChildItem $env:TEMP -Filter '*postgres*.log' -ErrorAction SilentlyContinue |
          Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if ($logs) {
    Write-Host "`n--- Last lines of $($logs.FullName) ---" -ForegroundColor Yellow
    Get-Content $logs.FullName -Tail 25 | ForEach-Object { Write-Host "    $_" }
    Write-Host '--- end ---' -ForegroundColor Yellow
  }
}

function Find-PgBin {
  $dirs = Get-ChildItem 'C:\Program Files\PostgreSQL' -Directory -ErrorAction SilentlyContinue |
          Where-Object { Test-Path (Join-Path $_.FullName 'bin\psql.exe') } |
          Sort-Object { [int]($_.Name -replace '\D.*$', '') } -Descending
  if ($dirs) { return (Join-Path $dirs[0].FullName 'bin') }
  return $null
}

# ---------------------------------------------------------------- checks
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
  [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) { Fail 'Run this as Administrator (right-click PowerShell, Run as administrator, or double-click Setup.bat).' }
if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
  Fail 'winget is missing. Install "App Installer" from the Microsoft Store, then run this again.'
}

# ---------------------------------------------------------------- software
Step 'Preparing winget (first use downloads its package list)'
$wv = [version]((winget --version) -replace '^v', '' -replace '-.*$', '')
if ($wv -lt [version]'1.4') { Fail "winget $wv is too old. Update 'App Installer' in the Microsoft Store, then run this again." }
& winget source update --name winget --disable-interactivity
Ok 'ready'

Step 'Checking Git'
Refresh-Path
if (Get-Command git -ErrorAction SilentlyContinue) { Ok 'already installed' } else {
  Winget-Install 'Git.Git' | Out-Null
  if (-not (Get-Command git -ErrorAction SilentlyContinue)) { Fail 'Git did not install. Restart the PC and run setup again.' }
  Ok 'installed'
}

Step 'Checking Node.js'
if (Get-Command node -ErrorAction SilentlyContinue) {
  $nodeMajor = [int]((node --version) -replace '^v(\d+).*', '$1')
  if ($nodeMajor -lt 20) { Winget-Install 'OpenJS.NodeJS.LTS' | Out-Null; Ok 'upgraded' } else { Ok "already installed ($(node --version))" }
} else { Winget-Install 'OpenJS.NodeJS.LTS' | Out-Null; Ok 'installed' }
$NodeExe = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $NodeExe) { $NodeExe = 'C:\Program Files\nodejs\node.exe' }
if (-not (Test-Path $NodeExe)) { Fail 'Node.js was installed but node.exe was not found. Restart the PC and run setup again.' }
$NpmCmd = Join-Path (Split-Path $NodeExe) 'npm.cmd'

New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
$SuperFile = Join-Path $InstallDir '.postgres-admin-password'

Step 'Checking PostgreSQL'
$SuperPass = $null
$PgBin = Find-PgBin
if ($PgBin) {
  Ok "already installed ($PgBin)"
  $svc = Get-Service -Name 'postgresql*' -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $svc) {
    Fail "PostgreSQL files are in $PgBin but its service is missing, so an earlier install did not finish. Uninstall PostgreSQL in Settings > Apps, delete C:\Program Files\PostgreSQL, then run setup again."
  }
  if ($svc.Status -ne 'Running') { Start-Service $svc.Name -ErrorAction SilentlyContinue }
  if (Test-Path $SuperFile) { $SuperPass = (Get-Content $SuperFile -Raw).Trim() }
} else {
  $SuperPass = New-Password
  Set-Content -Path $SuperFile -Value $SuperPass -NoNewline
  # Only Administrators and SYSTEM may read the saved admin password.
  icacls $SuperFile /inheritance:r /grant:r '*S-1-5-32-544:F' '*S-1-5-18:F' | Out-Null
  $pgArgs = "--mode unattended --unattendedmodeui none --superpassword $SuperPass --serverport 5432 --disable-components stackbuilder"
  # The 390 MB download sometimes gets cut off by the server, so try winget twice...
  $wingetOk = $false
  for ($try = 1; $try -le 2 -and -not (Find-PgBin); $try++) {
    if ($try -gt 1) { Write-Host '    Download failed, trying again...' -ForegroundColor Yellow }
    $wingetOk = Winget-Install 'PostgreSQL.PostgreSQL.16' @('--override', $pgArgs)
  }
  # ...then fall back to downloading it ourselves with BITS, which resumes after drops.
  if (-not (Find-PgBin)) {
    Write-Host '    Downloading PostgreSQL directly instead (resumes if the connection drops)...' -ForegroundColor Yellow
    $url = (winget show --id PostgreSQL.PostgreSQL.16 --exact --source winget |
            Select-String 'Installer Url:\s*(\S+)' | Select-Object -First 1).Matches.Groups[1].Value
    if (-not $url) { $url = 'https://get.enterprisedb.com/postgresql/postgresql-16.16-3-windows-x64.exe' }
    $exe = Join-Path $env:TEMP 'postgresql-setup.exe'
    $got = $false
    for ($try = 1; $try -le 5 -and -not $got; $try++) {
      try {
        Start-BitsTransfer -Source $url -Destination $exe -DisplayName 'PostgreSQL download' -ErrorAction Stop
        $got = $true
      } catch {
        Write-Host "    Download attempt $try failed: $($_.Exception.Message)" -ForegroundColor Yellow
        Start-Sleep -Seconds (10 * $try)
      }
    }
    if (-not $got) {
      Remove-Item $SuperFile -Force -ErrorAction SilentlyContinue
      Fail "Could not download PostgreSQL from $url. Check the internet connection and run setup again later."
    }
    Write-Host '    Installing PostgreSQL. This takes a few minutes with no new output; please wait.' -ForegroundColor Yellow
    $p = Start-Process -FilePath $exe -ArgumentList $pgArgs -Wait -PassThru
    Write-Host "    PostgreSQL installer finished (code $($p.ExitCode))."
    $wingetOk = $true
  }
  # Judge by the result, not winget's code: the PostgreSQL installer's codes are unreliable.
  $PgBin = Find-PgBin
  $svc = Get-Service -Name 'postgresql*' -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $PgBin -or -not $svc) {
    Show-PgInstallLog
    Remove-Item $SuperFile -Force -ErrorAction SilentlyContinue
    Fail 'PostgreSQL did not install. Send the lines above (or a photo of this window) to get it fixed.'
  }
  if ($svc.Status -ne 'Running') { Start-Service $svc.Name -ErrorAction SilentlyContinue }
  if (-not $wingetOk) { Write-Host '    PostgreSQL is installed despite that code, carrying on.' -ForegroundColor Yellow }
  Ok "installed ($PgBin)"
}
$Psql = Join-Path $PgBin 'psql.exe'

# ---------------------------------------------------------------- app files
Step "Getting the app into $InstallDir"
$safe = $InstallDir -replace '\\', '/'
if (-not (git config --global --get-all safe.directory | Where-Object { $_ -eq $safe })) {
  git config --global --add safe.directory $safe   # folder is owned by Administrators
}
if (Test-Path (Join-Path $InstallDir '.git')) {
  git -C $InstallDir fetch origin $Branch
  git -C $InstallDir checkout $Branch
  git -C $InstallDir pull --ff-only origin $Branch
  if ($LASTEXITCODE -ne 0) { Fail 'git pull failed.' }
  Ok 'updated'
} else {
  # Works for an empty folder, a folder holding only the saved password, or an unzipped copy.
  git -C $InstallDir init -q
  Quiet { git -C $InstallDir remote remove origin }
  git -C $InstallDir remote add origin $RepoUrl
  git -C $InstallDir fetch origin $Branch
  if ($LASTEXITCODE -ne 0) { Fail 'Could not download the app. Check the internet connection.' }
  git -C $InstallDir reset -q --hard FETCH_HEAD
  git -C $InstallDir checkout -q -B $Branch
  git -C $InstallDir branch -q --set-upstream-to "origin/$Branch"
  Ok 'downloaded'
}

Step 'Installing app packages'
Push-Location $InstallDir
& $NpmCmd ci --omit=dev --no-audit --no-fund
if ($LASTEXITCODE -ne 0) { Pop-Location; Fail 'npm ci failed.' }
Pop-Location
Ok 'done'

# ---------------------------------------------------------------- database
Step 'Setting up the database'
$EnvFile = Join-Path $InstallDir '.env'
if (Test-Path $EnvFile) {
  Ok '.env already exists, keeping it'
} else {
  if (-not $SuperPass) {
    $sec = Read-Host -AsSecureString 'Enter the password of the PostgreSQL "postgres" user on this PC'
    $SuperPass = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
  }
  $env:PGPASSWORD = $SuperPass
  $ready = $false
  for ($i = 0; $i -lt 30; $i++) {   # the service can take a moment after install
    Quiet { & $Psql -h localhost -U postgres -d postgres -tAc 'SELECT 1' }
    if ($LASTEXITCODE -eq 0) { $ready = $true; break }
    Start-Sleep -Seconds 2
  }
  if (-not $ready) { Fail 'Cannot sign in to PostgreSQL as "postgres". Check the password and that the postgresql service is running.' }
  $AppPass = New-Password
  & $Psql -h localhost -U postgres -d postgres -v ON_ERROR_STOP=1 -c @"
DO `$`$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'sim') THEN
    ALTER ROLE sim LOGIN PASSWORD '$AppPass';
  ELSE
    CREATE ROLE sim LOGIN PASSWORD '$AppPass';
  END IF;
END `$`$;
"@ | Out-Null
  if ($LASTEXITCODE -ne 0) { Fail 'Could not create the database user.' }
  $hasDb = & $Psql -h localhost -U postgres -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname = 'sim'"
  if ("$hasDb".Trim() -ne '1') {
    & $Psql -h localhost -U postgres -d postgres -v ON_ERROR_STOP=1 -c 'CREATE DATABASE sim OWNER sim' | Out-Null
    if ($LASTEXITCODE -ne 0) { Fail 'Could not create the database.' }
  }
  @"
DATABASE_URL=postgres://sim:$AppPass@localhost:5432/sim
PORT=$Port
HOST=0.0.0.0
PG_BIN=$PgBin
"@ | Set-Content -Path $EnvFile -Encoding ascii
  icacls $EnvFile /inheritance:r /grant:r '*S-1-5-32-544:F' '*S-1-5-18:F' | Out-Null
  Remove-Item Env:PGPASSWORD
  Ok 'database "sim" ready'
}

# ---------------------------------------------------------------- network
Step "Opening port $Port for the shop network"
if (-not (Get-NetFirewallRule -DisplayName $TaskName -ErrorAction SilentlyContinue)) {
  New-NetFirewallRule -DisplayName $TaskName -Direction Inbound -Action Allow -Protocol TCP `
    -LocalPort $Port -Profile Private, Domain | Out-Null
}
Ok 'firewall rule in place (Private and Domain networks)'
$public = Get-NetConnectionProfile -ErrorAction SilentlyContinue | Where-Object NetworkCategory -eq 'Public'
if ($public) {
  Write-Host "    Note: network '$($public[0].Name)' is set to Public, so other PCs cannot connect." -ForegroundColor Yellow
  Write-Host "    Change it to Private in Settings > Network & internet if this is the shop network." -ForegroundColor Yellow
}

# ---------------------------------------------------------------- auto start
Step 'Making the app start with Windows'
$LogDir = Join-Path $InstallDir 'logs'
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
$action = New-ScheduledTaskAction -Execute $NodeExe `
  -Argument "`"$InstallDir\src\server.js`" --log `"$LogDir\server.log`"" -WorkingDirectory $InstallDir
$trigger = New-ScheduledTaskTrigger -AtStartup
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 `
  -RestartInterval (New-TimeSpan -Minutes 1) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable
Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal `
  -Settings $settings -Force | Out-Null
Ok "task '$TaskName' registered"

$bAction = New-ScheduledTaskAction -Execute 'powershell.exe' `
  -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$InstallDir\scripts\backup.ps1`"" -WorkingDirectory $InstallDir
$bTrigger = New-ScheduledTaskTrigger -Daily -At '11:00 PM'
Register-ScheduledTask -TaskName $BackupTaskName -Action $bAction -Trigger $bTrigger -Principal $principal `
  -Settings (New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries) -Force | Out-Null
Ok "nightly backup at 11 PM into $InstallDir\backups"

# Keep the PC awake while plugged in, so other PCs can always reach it.
powercfg /change standby-timeout-ac 0 | Out-Null
Ok 'sleep turned off while plugged in'

# ---------------------------------------------------------------- start
Step 'Starting the app'
Start-ScheduledTask -TaskName $TaskName
$up = $false
for ($i = 0; $i -lt 30; $i++) {
  Start-Sleep -Seconds 1
  try { Invoke-RestMethod "http://localhost:$Port/api/health" -TimeoutSec 2 | Out-Null; $up = $true; break } catch {}
}
if (-not $up) { Fail "The app did not start. Look at $LogDir\server.log" }

$ips = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
       Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and $_.PrefixOrigin -ne 'WellKnown' } |
       Select-Object -ExpandProperty IPAddress
Write-Host "`nAll done. Parts Inventory is running." -ForegroundColor Green
Write-Host "  On this PC:          http://localhost:$Port"
foreach ($ip in $ips) { Write-Host "  On the shop network: http://${ip}:$Port" }
Write-Host "`nTo update later, double-click $InstallDir\Update.bat"
Start-Process "http://localhost:$Port"
