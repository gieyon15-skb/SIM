# Parts Inventory - update to the latest version from GitHub.
# Double-click Update.bat in the app folder (it asks for Administrator).
$ErrorActionPreference = 'Stop'
$InstallDir = Split-Path -Parent $PSScriptRoot
$TaskName = 'Parts Inventory'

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
$Branch = (git -C $InstallDir rev-parse --abbrev-ref HEAD).Trim()

function Test-App([int]$p) {
  # Plain .NET request with no proxy: works on any Windows PowerShell setup.
  try {
    $r = [Net.WebRequest]::Create("http://127.0.0.1:$p/api/health")
    $r.Proxy = $null; $r.Timeout = 3000
    $resp = $r.GetResponse(); $ok = [int]$resp.StatusCode -eq 200; $resp.Close(); return $ok
  } catch { return $false }
}

function Start-App {
  Start-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
}

Write-Host '==> Stopping the app' -ForegroundColor Cyan
Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
$server = Join-Path $InstallDir 'src\server.js'
Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" |
  Where-Object { $_.CommandLine -like "*$server*" } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

try {
  Write-Host "==> Taking a backup first" -ForegroundColor Cyan
  node (Join-Path $InstallDir 'src\backup.js')
  if ($LASTEXITCODE -ne 0) { throw 'Backup failed, so nothing was changed.' }

  Write-Host "==> Downloading the latest version ($Branch)" -ForegroundColor Cyan
  $before = (git -C $InstallDir rev-parse HEAD).Trim()
  git -C $InstallDir pull --ff-only origin $Branch
  if ($LASTEXITCODE -ne 0) { throw 'git pull failed. Did someone edit files in the app folder?' }
  $after = (git -C $InstallDir rev-parse HEAD).Trim()

  if ($before -eq $after) {
    Write-Host '    Already up to date.' -ForegroundColor Green
  } else {
    git -C $InstallDir log --oneline "$before..$after"
    Write-Host '==> Installing packages' -ForegroundColor Cyan
    Push-Location $InstallDir
    npm ci --omit=dev --no-audit --no-fund
    $code = $LASTEXITCODE
    Pop-Location
    if ($code -ne 0) { throw 'npm ci failed.' }
  }
} catch {
  Write-Host "`nUPDATE FAILED: $_" -ForegroundColor Red
  Write-Host 'Starting the app again on the version it had.' -ForegroundColor Yellow
  Start-App
  throw
}

Write-Host '==> Starting the app' -ForegroundColor Cyan
Start-App
$port = 3000
$envLine = Get-Content (Join-Path $InstallDir '.env') | Where-Object { $_ -match '^PORT=' }
if ($envLine) { $port = [int]($envLine -replace '^PORT=', '') }
for ($i = 0; $i -lt 90; $i++) {
  Start-Sleep -Seconds 1
  if (Test-App $port) { Write-Host "`nUpdate done. The app is running." -ForegroundColor Green; exit 0 }
}
Write-Host "`nThe app did not come back. Look at $InstallDir\logs\server.log" -ForegroundColor Red
exit 1
