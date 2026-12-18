<#
  Starts an isolated OneHome test instance of one branch with Smart Home test data.
  - own git worktree under %TEMP%\onehome-wt\<Name> (the branch itself and the working tree stay untouched),
    (a branch without the seed hook can pass -SeedBranch chore/smarthome-test-seed to get it cherry-picked)
  - own data directory under %TEMP%\onehome-data-<Name>; the productive data/ is never used
  - admin password of the instance: OneHome-Test!2026
  Usage: ./scripts/dev/start-test-instance.ps1 -Branch feat/smarthome-room-normalization -Port 3101 -Name rooms
#>
param(
  [Parameter(Mandatory)] [string] $Branch,
  [Parameter(Mandatory)] [int] $Port,
  [Parameter(Mandatory)] [string] $Name,
  [string] $SeedBranch = '',
  [string] $Repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
)
$ErrorActionPreference = 'Stop'
$wtRoot = Join-Path $env:TEMP 'onehome-wt'
$wt = Join-Path $wtRoot $Name
$data = Join-Path $env:TEMP "onehome-data-$Name"
$seedFile = Join-Path $data 'smarthome-seed.json'
$password = 'OneHome-Test!2026'

# Stop the OneHome test instance that holds the port (only node running dist-server)
foreach ($c in Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) {
  $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$($c.OwningProcess)"
  if ($proc.CommandLine -like '*dist-server*index.js*') { Stop-Process -Id $c.OwningProcess -Force; Start-Sleep 1 }
  else { throw "Port $Port is used by another program (PID $($c.OwningProcess))." }
}

New-Item -ItemType Directory -Force $wtRoot | Out-Null
# The packages are a junction: remove the link itself first, git must never delete through it
if (Test-Path (Join-Path $wt 'node_modules')) { cmd /c rmdir (Join-Path $wt 'node_modules') }
if (Test-Path $wt) { git -C $Repo worktree remove --force $wt }
if (Test-Path $wt) { Remove-Item $wt -Recurse -Force }
git -C $Repo worktree prune
git -C $Repo worktree add --detach $wt $Branch | Out-Null
# Branches that already carry the seed hook (server/lib/seedSmartHome.ts) need no cherry-pick
if ($SeedBranch -and -not (Test-Path (Join-Path $wt 'server\lib\seedSmartHome.ts'))) {
  git -C $wt cherry-pick $SeedBranch | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Seed commit does not apply on $Branch" }
}

# Reuse the installed packages
if (-not (Test-Path (Join-Path $wt 'node_modules'))) {
  New-Item -ItemType Junction -Path (Join-Path $wt 'node_modules') -Target (Join-Path $Repo 'node_modules') | Out-Null
}
Push-Location $wt
try { npm run build | Out-Null; if ($LASTEXITCODE -ne 0) { throw 'Build failed' } } finally { Pop-Location }

# Fresh data directory every time, so every start is reproducible
if (Test-Path $data) { Remove-Item -Recurse -Force $data }
New-Item -ItemType Directory -Force $data | Out-Null
node (Join-Path $wt 'scripts\dev\smarthome-seed.mjs') $seedFile | Out-Null

$env:PORT = "$Port"
$env:ONEHOME_DATA_DIR = $data
$env:ONEHOME_DISABLE_STARTUP_SCAN = '1'
$env:ONEHOME_SEED_SMARTHOME_FILE = $seedFile
$p = Start-Process node -ArgumentList 'dist-server/server/index.js' -WorkingDirectory $wt -PassThru -WindowStyle Hidden `
  -RedirectStandardOutput (Join-Path $data 'out.log') -RedirectStandardError (Join-Path $data 'err.log')

$base = "http://localhost:$Port"
$ok = $false
for ($i = 0; $i -lt 30 -and -not $ok; $i++) {
  Start-Sleep 1
  try { $ok = (Invoke-WebRequest "$base/api/health" -UseBasicParsing).StatusCode -eq 200 } catch {}
}
if (-not $ok) { throw "Instance did not start, see $data\err.log" }

# The first unlock of an instance without admin password sets it
Invoke-WebRequest "$base/api/admin/auth/unlock" -Method Post -ContentType 'application/json' `
  -Body (@{ password = $password } | ConvertTo-Json) -UseBasicParsing | Out-Null
# Realistic family (parents with PIN, smart-home right, released cameras), if the branch carries the seed
$profileSeed = Join-Path $wt 'scripts\dev\seed-test-profiles.mjs'
if (Test-Path $profileSeed) { node $profileSeed $base $password | Out-Null; if ($LASTEXITCODE -ne 0) { throw 'Profile seed failed' } }
$health = (Invoke-WebRequest "$base/api/health" -UseBasicParsing).Content
Write-Output "OK $Branch -> $base (PID $($p.Id)); $health; admin password: $password; data: $data"
