# Parts Inventory - one-step Windows setup.
#
# Installs what is missing (Git, Node.js, its own PostgreSQL), downloads the app, creates the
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
  Write-Host "    (If it ever looks frozen, press Enter once.)" -ForegroundColor Yellow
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

function Test-App([int]$p) {
  # Plain .NET request with no proxy: works on any Windows PowerShell setup.
  try {
    $r = [Net.WebRequest]::Create("http://127.0.0.1:$p/api/health")
    $r.Proxy = $null; $r.Timeout = 3000
    $resp = $r.GetResponse(); $ok = [int]$resp.StatusCode -eq 200; $resp.Close(); return $ok
  } catch { return $false }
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

Step 'Checking the Microsoft Visual C++ runtime (PostgreSQL needs it)'
if (Test-Path "$env:SystemRoot\System32\vcruntime140_1.dll") { Ok 'already installed' } else {
  Winget-Install 'Microsoft.VCRedist.2015+.x64' | Out-Null
  if (-not (Test-Path "$env:SystemRoot\System32\vcruntime140_1.dll")) { Fail 'The Visual C++ runtime did not install. Restart the PC and run setup again.' }
  Ok 'installed'
}

New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null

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
# PostgreSQL is kept inside the app folder and runs as its own Windows service on port 5433,
# so it never clashes with another PostgreSQL. Its program files come from the npm registry
# (about 40 MB), the same place the app's other packages come from.
$PgVersion = '18.7.0-beta.19'   # npm package @embedded-postgres/windows-x64 = PostgreSQL 18.7
$PgPort = 5433
$PgService = 'SIM-PostgreSQL'
$PgDir = Join-Path $InstallDir 'pgsql'
$PgData = Join-Path $InstallDir 'pgdata'
$SuperFile = Join-Path $InstallDir '.postgres-admin-password'

Step 'Checking the database server (PostgreSQL 18)'
if (-not (Test-Path (Join-Path $PgDir 'bin\postgres.exe'))) {
  Write-Host '    Downloading PostgreSQL (about 40 MB)...' -ForegroundColor Yellow
  $tmp = Join-Path $env:TEMP ('sim-pg-' + [guid]::NewGuid())
  New-Item -ItemType Directory -Force -Path $tmp | Out-Null
  Push-Location $tmp
  & $NpmCmd pack "@embedded-postgres/windows-x64@$PgVersion" --silent | Out-Null
  $code = $LASTEXITCODE
  Pop-Location
  $tgz = Get-ChildItem $tmp -Filter '*.tgz' | Select-Object -First 1
  if ($code -ne 0 -or -not $tgz) { Fail 'Could not download PostgreSQL. Check the internet connection and run setup again.' }
  & "$env:SystemRoot\System32\tar.exe" -xzf $tgz.FullName -C $tmp
  if ($LASTEXITCODE -ne 0) { Fail 'Could not unpack PostgreSQL.' }
  if (Test-Path $PgDir) { Remove-Item $PgDir -Recurse -Force }
  Move-Item (Join-Path $tmp 'package\native') $PgDir
  Remove-Item $tmp -Recurse -Force
  Ok "downloaded to $PgDir"
} else { Ok 'program files present' }
$PgBin = Join-Path $PgDir 'bin'

# Accounts by SID so this works on any Windows language.
$NetSvc = (New-Object Security.Principal.SecurityIdentifier 'S-1-5-20').Translate([Security.Principal.NTAccount]).Value
$Me = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value

if (-not (Test-Path (Join-Path $PgData 'PG_VERSION'))) {
  Step 'Creating the database storage'
  $SuperPass = New-Password
  Set-Content -Path $SuperFile -Value $SuperPass -NoNewline
  icacls $SuperFile /inheritance:r /grant:r '*S-1-5-32-544:F' '*S-1-5-18:F' | Out-Null
  New-Item -ItemType Directory -Force -Path $PgData | Out-Null
  icacls $PgData /grant "*${Me}:(OI)(CI)F" '*S-1-5-20:(OI)(CI)F' | Out-Null
  # initdb drops admin rights while it runs, so give it a password file it can read, then delete it.
  $pwTmp = Join-Path $env:TEMP ('sim-pw-' + [guid]::NewGuid())
  Set-Content -Path $pwTmp -Value $SuperPass -NoNewline -Encoding ascii
  & (Join-Path $PgBin 'initdb.exe') -D $PgData -U postgres -A scram-sha-256 --pwfile $pwTmp -E UTF8 --no-locale | Out-Host
  $code = $LASTEXITCODE
  Remove-Item $pwTmp -Force
  if ($code -ne 0) { Fail 'initdb failed (see the lines above).' }
  Add-Content -Path (Join-Path $PgData 'postgresql.conf') -Encoding ascii -Value @"

# Parts Inventory settings
port = $PgPort
listen_addresses = 'localhost'
"@
  Ok 'created'
} else {
  if (-not (Test-Path $SuperFile)) { Fail "Database storage exists in $PgData but $SuperFile is missing." }
  $SuperPass = (Get-Content $SuperFile -Raw).Trim()
}

Step 'Making the database start with Windows'
if (-not (Get-Service -Name $PgService -ErrorAction SilentlyContinue)) {
  & (Join-Path $PgBin 'pg_ctl.exe') register -N $PgService -D $PgData -S auto -U $NetSvc | Out-Host
  if ($LASTEXITCODE -ne 0) { Fail 'Could not register the database service.' }
}
if ((Get-Service -Name $PgService).Status -ne 'Running') {
  try { Start-Service $PgService } catch {
    Fail "The database service would not start. Event Viewer > Windows Logs > Application may say why. ($($_.Exception.Message))"
  }
}
Ok "service '$PgService' running on port $PgPort"

Step 'Setting up the app database'
$EnvFile = Join-Path $InstallDir '.env'
if (Test-Path $EnvFile) {
  Ok '.env already exists, keeping it'
  $url = (Get-Content $EnvFile | Where-Object { $_ -match '^DATABASE_URL=' }) -replace '^DATABASE_URL=', ''
  if ($url -and $url -notmatch ":$PgPort/") {
    $shown = $url -replace ':[^:@/]*@', ':***@'   # hide the password
    Write-Host "    Note: the app still uses an older PostgreSQL ($shown)." -ForegroundColor Yellow
    Write-Host "    To switch to the built-in one, delete $EnvFile and run setup again (data in the old one is not moved)." -ForegroundColor Yellow
  }
} else {
  $AppPass = New-Password
  $env:SUPER_URL = "postgres://postgres:$SuperPass@localhost:$PgPort/postgres"
  $env:APP_PASSWORD = $AppPass
  & $NodeExe (Join-Path $InstallDir 'src\setup-db.js') | Out-Host
  $code = $LASTEXITCODE
  Remove-Item Env:SUPER_URL, Env:APP_PASSWORD
  if ($code -ne 0) { Fail 'Could not create the app database (see the line above).' }
  @"
DATABASE_URL=postgres://sim:$AppPass@localhost:$PgPort/sim
PORT=$Port
HOST=0.0.0.0
"@ | Set-Content -Path $EnvFile -Encoding ascii
  icacls $EnvFile /inheritance:r /grant:r '*S-1-5-32-544:F' '*S-1-5-18:F' | Out-Null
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

$bAction = New-ScheduledTaskAction -Execute $NodeExe `
  -Argument "`"$InstallDir\src\backup.js`"" -WorkingDirectory $InstallDir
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
for ($i = 0; $i -lt 90; $i++) {
  Start-Sleep -Seconds 1
  if (Test-App $Port) { $up = $true; break }
}
if (-not $up) { Fail "The app did not answer within 90 seconds. Try http://localhost:$Port in a browser; if it does not open, look at $LogDir\server.log" }

$ips = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
       Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and $_.PrefixOrigin -ne 'WellKnown' } |
       Select-Object -ExpandProperty IPAddress
Write-Host "`nAll done. Parts Inventory is running." -ForegroundColor Green
Write-Host "  On this PC:          http://localhost:$Port"
foreach ($ip in $ips) { Write-Host "  On the shop network: http://${ip}:$Port" }
Write-Host "`nTo update later, double-click $InstallDir\Update.bat"
Start-Process "http://localhost:$Port"
