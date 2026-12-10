# Parts Inventory - save a full copy of the database into the backups folder.
# Runs every night from Task Scheduler (set up by install.ps1). Keeps the last 30 backups.
$ErrorActionPreference = 'Stop'
$InstallDir = Split-Path -Parent $PSScriptRoot
$conf = @{}
Get-Content (Join-Path $InstallDir '.env') | Where-Object { $_ -match '^\s*[A-Z_]+=' } | ForEach-Object {
  $k, $v = $_ -split '=', 2; $conf[$k.Trim()] = $v.Trim()
}
$pgDump = if ($conf.PG_BIN) { Join-Path $conf.PG_BIN 'pg_dump.exe' } else { 'pg_dump' }
$dir = Join-Path $InstallDir 'backups'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$file = Join-Path $dir ('sim_' + (Get-Date -Format 'yyyy-MM-dd_HHmm') + '.dump')
& $pgDump --format=custom --file $file $conf.DATABASE_URL
if ($LASTEXITCODE -ne 0) { throw 'Backup failed.' }
Write-Host "Saved $file"
Get-ChildItem $dir -Filter 'sim_*.dump' | Sort-Object Name -Descending | Select-Object -Skip 30 | Remove-Item
